import ipaddress
from urllib.parse import urlsplit


def is_local(host: str | None) -> bool:
    if not host:
        return False
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def host_allowed(host_header: str, allow_remote: bool) -> bool:
    """Reject non-local Host headers (DNS rebinding) unless remote access was explicitly enabled."""
    return allow_remote or is_local(urlsplit(f"//{host_header}").hostname)
