"""Local filesystem image plugin."""

import hashlib
import os
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from loguru import logger
from PIL import Image, ImageOps

from app.config import resolve_path, settings
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import ImagePlugin
from app.utils.photo_folders import RESERVED_FOLDERS, InvalidFolder, normalize_folder

# A share-link folder holds this hidden file; only such subfolders are scanned.
SHARE_FOLDER_MARKER = ".calvin-share"


def _default_image_dir() -> Path:
    """Resolve the image directory: IMAGE_DIR env var, else settings.image_dir.

    The env var is re-read so a change made after startup (tests do this)
    still applies; relative values resolve like every other path setting.
    """
    image_dir_str = os.getenv("IMAGE_DIR")
    if image_dir_str:
        return resolve_path(Path(image_dir_str))
    return settings.image_dir


class LocalImagePlugin(ImagePlugin):
    """Local filesystem image plugin."""

    metadata = PluginMetadata(
        type_id="local",
        name="Local Images",
        description="Upload and store images on the server. Images are stored in Calvin's data directory",
        default_instance_name="Local Images",
        supports_multiple_instances=False,
        fixed_instance_id="local-images",
        ui_sections=[
            {
                "id": "upload",
                "type": "upload",
                "title": "Upload Images",
                "accept": "image/*",
                "multiple": True,
                "help_text": "Select one or more image files to upload (JPG, PNG, WebP, GIF)",
            },
        ],
    )

    def __init__(self, plugin_id: str, name: str, enabled: bool = True):
        super().__init__(plugin_id, name, enabled)
        self.thumbnail_size = (200, 200)
        self.supported_formats = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
        self._images: list[dict[str, Any]] = []
        self._set_image_dir(_default_image_dir())

    def _set_image_dir(self, image_dir: Path) -> None:
        """Point the plugin at an image directory, creating it and its thumbnails dir."""
        self.image_dir = Path(image_dir)
        self.image_dir.mkdir(parents=True, exist_ok=True)
        self.thumbnail_dir = self.image_dir / "thumbnails"
        self.thumbnail_dir.mkdir(parents=True, exist_ok=True)

    async def initialize(self) -> None:
        """Initialize the plugin."""
        # Scan images on initialization
        await self.scan_images()

    async def configure(self, config: dict[str, Any]) -> None:
        """
        Configure the plugin with new settings.

        Args:
            config: Configuration dictionary
        """
        await super().configure(config)

        # The IMAGE_DIR / data-dir setting always decides where images live.
        # Older installs stored image_dir/thumbnail_dir (a cwd-relative
        # "./data/images") in this instance's config; those keys are ignored.
        new_image_dir = _default_image_dir()
        if self.image_dir != new_image_dir:
            logger.info(
                f"[Local Images] image dir changed from {self.image_dir} "
                f"to {new_image_dir}, updating plugin"
            )
            self._set_image_dir(new_image_dir)

    async def get_images(self) -> list[dict[str, Any]]:
        """
        Get list of all available images.

        Returns:
            List of image metadata dictionaries
        """
        logger.debug("get_images() called for plugin {}", self.plugin_id)
        logger.debug("image_dir: {}", self.image_dir)
        cache_size = len(self._images) if self._images else 0
        logger.debug("_images cache before scan: {} images", cache_size)
        await self.scan_images()
        cache_size_after = len(self._images) if self._images else 0
        logger.debug("_images cache after scan: {} images", cache_size_after)
        result = self._images.copy()
        logger.debug("Returning {} images", len(result))
        return result

    async def get_image(self, image_id: str) -> dict[str, Any] | None:
        """
        Get image metadata by ID.

        Args:
            image_id: Image identifier

        Returns:
            Image metadata dictionary or None if not found
        """
        await self.scan_images()
        for img in self._images:
            if img["id"] == image_id:
                return img.copy()
        return None

    async def get_image_data(self, image_id: str) -> bytes | None:
        """
        Get image file data by ID.

        Args:
            image_id: Image identifier

        Returns:
            Image file data as bytes or None if not found
        """
        img = await self.get_image(image_id)
        if not img:
            return None

        try:
            with open(img["path"], "rb") as f:
                return f.read()
        except Exception:
            logger.exception("Error reading image file {}", img["path"])
            return None

    async def scan_images(self) -> list[dict[str, Any]]:
        """
        Scan for new/updated images.

        Returns:
            List of image metadata dictionaries
        """
        logger.debug(f"[Local Images] scan_images() called for plugin {self.plugin_id}")
        logger.debug(f"[Local Images] image_dir: {self.image_dir}")
        logger.debug(f"[Local Images] image_dir exists: {self.image_dir.exists()}")

        # Track existing image IDs to detect new images
        existing_image_ids = {img["id"] for img in self._images} if self._images else set()

        images = []
        if not self.image_dir.exists():
            logger.warning(f"[Local Images] image_dir does not exist: {self.image_dir}")
            self._images = []
            return []

        all_files = self._candidate_files()
        logger.debug(f"[Local Images] Found {len(all_files)} files/dirs in image_dir")

        for file_path in all_files:
            if file_path.is_file() and file_path.suffix.lower() in self.supported_formats:
                try:
                    logger.debug(f"[Local Images] Processing image file: {file_path.name}")
                    # Get image metadata
                    with Image.open(file_path) as img:
                        width, height = img.size
                        file_stat = file_path.stat()
                        file_size = file_stat.st_size

                        # Generate image ID from file path hash
                        image_id = self.image_id_for(file_path)

                        # Generate thumbnail if it doesn't exist
                        thumbnail_path = self._get_thumbnail_path(image_id)
                        if not thumbnail_path.exists():
                            self._generate_thumbnail(file_path, thumbnail_path)

                        image_metadata = {
                            "id": image_id,
                            "filename": file_path.name,
                            "path": str(file_path),
                            "width": width,
                            "height": height,
                            "size": file_size,
                            # The Local photos browser shows when each photo was written.
                            "modified": datetime.fromtimestamp(file_stat.st_mtime, UTC).isoformat(),
                            "format": file_path.suffix.lower(),
                            # "" for the image dir itself, else its one-level subfolder.
                            "folder": (
                                file_path.parent.name if file_path.parent != self.image_dir else ""
                            ),
                            "source": self.plugin_id,  # Mark which plugin provided this
                        }
                        images.append(image_metadata)

                        # Emit image_uploaded event for new images (detected by scan)
                        # This works for images added by any source (IMAP, manual upload, etc.)
                        if image_id not in existing_image_ids:
                            try:
                                await self.emit_event(
                                    "image_uploaded",
                                    {
                                        "image_id": image_id,
                                        "filename": file_path.name,
                                        "path": str(file_path),
                                        "plugin_id": self.plugin_id,
                                    },
                                    wait_for_handlers=False,  # Fire-and-forget
                                )
                                logger.debug(
                                    f"[Local Images] Emitted image_uploaded event for new image: "
                                    f"{file_path.name}"
                                )
                            except Exception as e:
                                # Don't fail scan if event emission fails
                                logger.warning(
                                    f"[Local Images] Failed to emit image_uploaded event for "
                                    f"{file_path.name}: {e}"
                                )

                        logger.debug(
                            f"[Local Images] Added image: {file_path.name} (id: {image_id})"
                        )
                except Exception as e:
                    logger.warning(f"[Local Images] Error reading image {file_path}: {e}")
                    continue
            else:
                is_file = file_path.is_file()
                suffix = file_path.suffix.lower()
                logger.debug(
                    f"[Local Images] Skipping {file_path.name} "
                    f"(is_file: {is_file}, suffix: {suffix})"
                )

        logger.debug(f"[Local Images] scan_images() found {len(images)} images total")
        self._images = images
        return images

    def _folder_dirs(self) -> list[Path]:
        """Share-link folders: one-level subfolders that carry the share marker.

        Any other subfolder (an owner's archive, backups) stays out of the
        library, exactly as before share links existed. The marker stays when a
        link is revoked, so photos kept after a revoke stay on show.
        """
        if not self.image_dir.exists():
            return []
        return sorted(
            child
            for child in self.image_dir.iterdir()
            if child.is_dir()
            and not child.name.startswith(".")
            and child.name.casefold() not in RESERVED_FOLDERS
            and (child / SHARE_FOLDER_MARKER).is_file()
        )

    def mark_share_folder(self, folder: str) -> Path:
        """Create ``folder`` if needed and make it part of the library (share links)."""
        target = self.image_dir / normalize_folder(folder)
        target.mkdir(parents=True, exist_ok=True)
        (target / SHARE_FOLDER_MARKER).touch(exist_ok=True)
        return target

    def _candidate_files(self) -> list[Path]:
        """Entries of the image dir, then of each photo subfolder (calvin-mwqo)."""
        entries = sorted(self.image_dir.iterdir())
        for folder in self._folder_dirs():
            entries.extend(sorted(folder.iterdir()))
        return entries

    def list_folders(self) -> list[str]:
        """Names of the share-link folders, sorted."""
        return [folder.name for folder in self._folder_dirs()]

    def _safe_upload_path(self, filename: str, target_dir: Path | None = None) -> Path:
        """
        Turn an untrusted upload filename into a new file path inside image_dir.

        Keeps only the basename (either separator), falls back to a generated
        name for empty/hidden names, never reuses an existing file, and asserts
        the result is a direct child of image_dir (audit S3).
        """
        name = (filename or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
        if not name or name.startswith("."):
            suffix = Path(name).suffix.lower()
            suffix = suffix if suffix in self.supported_formats else ".jpg"
            name = f"upload-{uuid.uuid4().hex[:12]}{suffix}"
        directory = target_dir or self.image_dir
        file_path = directory / name
        if file_path.exists():
            file_path = directory / f"{file_path.stem}-{uuid.uuid4().hex[:8]}{file_path.suffix}"
        if file_path.resolve().parent != directory.resolve():
            raise ValueError(f"Upload filename escapes the image directory: {filename!r}")
        return file_path

    async def upload_image(
        self, file_data: bytes, filename: str, folder: str | None = None
    ) -> dict[str, Any] | None:
        """
        Upload an image to the local filesystem.

        Args:
            file_data: Image file data as bytes
            filename: Original filename
            folder: Optional subfolder of the image dir (created if missing)

        Returns:
            Image metadata dictionary or None if upload failed
        """
        try:
            # Ensure image directory exists
            self.image_dir.mkdir(parents=True, exist_ok=True)
            target_dir = self.image_dir
            if folder is not None:
                target_dir = self.mark_share_folder(folder)
            file_path = self._safe_upload_path(filename, target_dir)
            with open(file_path, "xb") as f:
                f.write(file_data)

            # Rescan to include new image
            await self.scan_images()

            # Return the new image
            image_id = self.image_id_for(file_path)
            return await self.get_image(image_id)
        except InvalidFolder:
            logger.warning("Refused upload into invalid folder {!r}", folder)
            return None
        except Exception:
            logger.exception("Error uploading image {}", filename)
            return None

    async def delete_image(self, image_id: str) -> bool:
        """
        Delete an image from the local filesystem.

        Args:
            image_id: Image identifier

        Returns:
            True if deleted, False if not found or deletion failed
        """
        img = await self.get_image(image_id)
        if not img:
            return False

        try:
            # Delete image file
            file_path = Path(img["path"])
            if file_path.exists():
                file_path.unlink()

            # Delete thumbnail if it exists
            thumbnail_path = self._get_thumbnail_path(image_id)
            if thumbnail_path.exists():
                thumbnail_path.unlink()

            # Rescan to update list
            await self.scan_images()
            return True
        except Exception:
            logger.exception("Error deleting image {}", image_id)
            return False

    @staticmethod
    def image_id_for(file_path: Path) -> str:
        """The id of the image at ``file_path`` (it changes when the image dir moves)."""
        return hashlib.md5(str(file_path).encode(), usedforsecurity=False).hexdigest()

    def _get_thumbnail_path(self, image_id: str) -> Path:
        """Get thumbnail path for an image ID."""
        return self.thumbnail_dir / f"{image_id}.jpg"

    def _generate_thumbnail(self, image_path: Path, thumbnail_path: Path) -> None:
        """Generate a thumbnail for an image."""
        try:
            # Ensure thumbnail directory exists
            self.thumbnail_dir.mkdir(parents=True, exist_ok=True)

            with Image.open(image_path) as img:
                # Handle EXIF orientation
                img = ImageOps.exif_transpose(img)

                # Create thumbnail maintaining aspect ratio
                img.thumbnail(self.thumbnail_size, Image.Resampling.LANCZOS)

                # Convert to RGB if necessary (for JPEG)
                if img.mode in ("RGBA", "LA", "P"):
                    background = Image.new("RGB", img.size, (255, 255, 255))
                    if img.mode == "P":
                        img = img.convert("RGBA")
                    background.paste(
                        img, mask=img.split()[-1] if img.mode in ("RGBA", "LA") else None
                    )
                    img = background
                elif img.mode != "RGB":
                    img = img.convert("RGB")

                # Save thumbnail as JPEG
                img.save(thumbnail_path, "JPEG", quality=85, optimize=True)
        except Exception:
            logger.exception("Error generating thumbnail for {}", image_path)

    def get_thumbnail_path(self, image_id: str) -> Path | None:
        """Get thumbnail path for an image by ID."""
        thumbnail_path = self._get_thumbnail_path(image_id)
        if thumbnail_path.exists():
            return thumbnail_path
        return None
