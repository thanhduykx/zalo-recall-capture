# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
"""Create/read this project's CA. Never modifies an OS trust store."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from mitmproxy.certs import CertStore


def prepare(directory: Path):
    directory.mkdir(parents=True, exist_ok=True)
    store = CertStore.from_store(directory, "mitmproxy", 2048)
    cert = store.default_ca._cert
    public = cert.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
    return {
        "thumbprint": cert.fingerprint(hashes.SHA1()).hex().upper(),
        "spki": base64.b64encode(hashlib.sha256(public).digest()).decode(),
        "certificate": str((directory / "mitmproxy-ca-cert.cer").resolve()),
        "trustStoreModified": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, required=True)
    print(json.dumps(prepare(parser.parse_args().directory)))
