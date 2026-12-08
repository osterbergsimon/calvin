# Calvin Documentation

Welcome to the Calvin documentation! Calvin is a lightweight, self-hosted home dashboard system for Raspberry Pi that displays calendars, photos, and external web services with keyboard navigation support.

## What is Calvin?

Calvin is a DAKBoard alternative designed to run on Raspberry Pi hardware. It provides:

- 📅 **Calendar Integration** - Connect to Google Calendar and other calendar services
- 🖼️ **Photo Slideshow** - Automatic image rotation and display
- 🌐 **Web Services** - Embed external web services and content
- ⌨️ **Keyboard Navigation** - Support for compact 7-button keyboards and full keyboards
- 🔌 **Plugin System** - Extensible plugin architecture for custom functionality
- 🔄 **Hot Reload** - Development mode with automatic reloading
- 📱 **Responsive Design** - Works on various display sizes and orientations
- 🐧 **Cross-Platform** - Develop on Windows/Linux, deploy on Raspberry Pi

## Quick Start

New to Calvin? Get started quickly:

1. **[Getting Started](setup/GETTING_STARTED.md)** - Complete guide covering all setup methods (native, Docker, dev containers)
2. **[Development Setup](setup/QUICKSTART_DEVELOP.md)** - Quick development setup on Windows
3. **Docker Setup** - Containerized development and production setup; see `docker/README.md`
4. **[Setup Scripts](setup/SETUP_SCRIPTS.md)** - Automated setup scripts for production and development
5. **[Production Setup](setup/SETUP_LINUX.md)** - Install Calvin on Raspberry Pi or Linux
6. **[Deployment Topologies](setup/DEPLOYMENT_TOPOLOGIES.md)** - All-in-one Pi vs. remote backend + kiosk Pi
7. **[Install a Kiosk Pi](setup/KIOSK_INSTALL.md)**: fresh SD card to Calvin kiosk with one command (Mode B)
8. **[Kiosk Provisioning & Self-Update](setup/KIOSK_PROVISIONING.md)** - Zero-touch Pi provisioning and admin-triggered display-agent updates from the server
9. **[Kiosk power](setup/KIOSK_POWER.md)** - Fixing under-voltage and touch resets with a USB-powered touch panel
10. **[Unraid Deployment](setup/UNRAID.md)** - Run the backend as an Unraid Docker app
11. **[Plugin Development](plugins/PLUGIN_DEVELOPMENT_GUIDE.md)** - Create your first plugin

## Documentation Structure

### Getting Started
- Installation guides for different platforms
- Quick start guides for development
- Configuration setup

### Releasing
- [Release process](RELEASING.md): develop → main promotion, release-please, tags and images

### Plugins
- Plugin development guide
- Plugin interface specification
- Installation and package format
- Frontend component integration

### Configuration
- Remote configuration
- Settings behavior
- [Backup and restore](configuration/BACKUP_RESTORE.md)
- [Public holidays](configuration/HOLIDAYS.md)
- [Data directory (`CALVIN_DATA_DIR`)](configuration/DATA_DIR.md)
- [Host control (`CALVIN_HOST_CONTROL`)](configuration/HOST_CONTROL.md)
- [Share links: let guests add photos](configuration/SHARE_LINKS.md)
- System configuration

### Integrations
- [MCP server for AI assistants](integrations/MCP.md)

### Architecture
- Event system documentation
- Plugin relationships and interactions
- System design

### Testing
- Backend testing
- End-to-end testing
- Test coverage information

## Contributing

We welcome contributions! Please see our [Contributing Guide](CONTRIBUTING.md) for details on how to get started.

## Resources

- **GitHub Repository**: [osterbergsimon/calvin](https://github.com/osterbergsimon/calvin)
- **Plugin Repository**: See [Plugin Repository Setup](plugins/PLUGIN_REPOSITORY_SETUP.md)

---

**Last Updated**: 2026
