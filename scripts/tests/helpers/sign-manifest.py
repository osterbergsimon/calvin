#!/usr/bin/env python3
"""Test helper: sign a kiosk bundle manifest the way the Calvin server does.

Standard library only (Ed25519 per RFC 8032), so the shell tests need no
package. Test keys only: the seeds are fixed and public.

    sign-manifest.py MANIFEST.json            signed manifest on stdout
    sign-manifest.py --seed HEX MANIFEST.json  sign with another key
    sign-manifest.py --previous-seed HEX ...   also sign with the key being rotated out
    sign-manifest.py --hmac-key HEX ...        add the older HMAC fields too
    sign-manifest.py --public [--seed HEX]     print the public key (64 hex)
    sign-manifest.py --fingerprint [--seed HEX]
"""

import argparse
import hashlib
import hmac
import json
import sys

DEFAULT_SEED = "11" * 32
CONTEXT = b"calvin-kiosk-manifest-v1\n"

P = 2**255 - 19
L = 2**252 + 27742317777372353535851937790883648493
D = -121665 * pow(121666, P - 2, P) % P


def _add(a, b):
    A = (a[1] - a[0]) * (b[1] - b[0]) % P
    B = (a[1] + a[0]) * (b[1] + b[0]) % P
    C = 2 * a[3] * b[3] * D % P
    Z = 2 * a[2] * b[2] % P
    E, F, G, H = B - A, Z - C, Z + C, B + A
    return (E * F % P, G * H % P, F * G % P, E * H % P)


def _mul(s, p):
    q = (0, 1, 1, 0)
    while s:
        if s & 1:
            q = _add(q, p)
        p = _add(p, p)
        s >>= 1
    return q


def _base():
    y = 4 * pow(5, P - 2, P) % P
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P:
        x = x * pow(2, (P - 1) // 4, P) % P
    if x & 1:
        x = P - x
    return (x, y, 1, x * y % P)


BASE = _base()


def _compress(p):
    zinv = pow(p[2], P - 2, P)
    x, y = p[0] * zinv % P, p[1] * zinv % P
    return (y | ((x & 1) << 255)).to_bytes(32, "little")


def _expand(seed):
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def public_key(seed):
    a, _ = _expand(seed)
    return _compress(_mul(a, BASE))


def sign(seed, message):
    a, prefix = _expand(seed)
    public = _compress(_mul(a, BASE))
    r = int.from_bytes(hashlib.sha512(prefix + message).digest(), "little") % L
    big_r = _compress(_mul(r, BASE))
    h = int.from_bytes(hashlib.sha512(big_r + public + message).digest(), "little") % L
    return big_r + ((r + h * a) % L).to_bytes(32, "little")


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()


def fingerprint(public_hex):
    digest = hashlib.sha256(bytes.fromhex(public_hex)).hexdigest()[:32]
    return "-".join(digest[i : i + 4] for i in range(0, 32, 4))


def sign_manifest(manifest, seeds, hmac_key=None):
    body = {
        k: v
        for k, v in manifest.items()
        if k not in ("signature", "sig_alg", "ed25519_signatures")
    }
    body["signing_key"] = public_key(seeds[0]).hex()
    message = CONTEXT + canonical(body)
    body["ed25519_signatures"] = [
        {"key": public_key(seed).hex(), "sig": sign(seed, message).hex()} for seed in seeds
    ]
    if hmac_key:
        tag = hmac.new(bytes.fromhex(hmac_key), canonical(body), hashlib.sha256).hexdigest()
        body["signature"] = tag
        body["sig_alg"] = "hmac-sha256"
    return body


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", default=DEFAULT_SEED)
    ap.add_argument("--previous-seed")
    ap.add_argument("--hmac-key")
    ap.add_argument("--public", action="store_true")
    ap.add_argument("--fingerprint", action="store_true")
    ap.add_argument("manifest", nargs="?")
    args = ap.parse_args()
    seed = bytes.fromhex(args.seed)
    if args.public or args.fingerprint:
        public = public_key(seed).hex()
        print(fingerprint(public) if args.fingerprint else public)
        return
    with open(args.manifest) if args.manifest else sys.stdin as fh:
        manifest = json.load(fh)
    seeds = [seed]
    if args.previous_seed:
        seeds.append(bytes.fromhex(args.previous_seed))
    json.dump(sign_manifest(manifest, seeds, args.hmac_key), sys.stdout)


if __name__ == "__main__":
    main()
