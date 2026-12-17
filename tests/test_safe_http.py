import io
import socket
import unittest
from unittest import mock

import safe_http


class SocketResponse:
    def __init__(self, wire):
        self.stream = io.BytesIO(wire)

    def makefile(self, mode):
        return self.stream

    def sendall(self, data):
        pass

    def setsockopt(self, *args):
        pass

    def settimeout(self, *args):
        pass

    def close(self):
        pass


class SafeHttpTests(unittest.TestCase):
    def test_slow_body_has_absolute_deadline(self):
        sock = SocketResponse(b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK')
        with mock.patch.object(socket, 'getaddrinfo', return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 80))]), mock.patch.object(socket, 'create_connection', return_value=sock), mock.patch('time.monotonic', side_effect=[0, 0, 0, 0, 5, 5, 5, 5]):
            with self.assertRaises(TimeoutError): safe_http.request('http://public.example/', timeout=1)

    def test_redirect_to_private_target_is_blocked_before_connection(self):
        wire = b'HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1/secret\r\nContent-Length: 0\r\n\r\n'
        def dns(host, port, **kwargs):
            address = "127.0.0.1" if host == "127.0.0.1" else "8.8.8.8"
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port))]
        with mock.patch.object(socket, "getaddrinfo", side_effect=dns), mock.patch.object(
            socket, "create_connection", return_value=SocketResponse(wire)
        ) as connect:
            with self.assertRaisesRegex(ValueError, "Private"):
                safe_http.request("http://public.example/start")
            self.assertEqual(connect.call_count, 1)

    def test_connection_uses_validated_ip_and_preserves_host_header(self):
        sock = SocketResponse(b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK')
        with mock.patch.object(socket, "getaddrinfo", return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 80))]), mock.patch.object(
            socket, "create_connection", return_value=sock
        ) as connect, mock.patch.object(sock, "sendall") as send:
            self.assertEqual(safe_http.request("http://public.example/")[1], b"OK")
            self.assertEqual(connect.call_args.args[0], ("8.8.8.8", 80))
            self.assertIn(b"Host: public.example", send.call_args.args[0])

    def test_response_limit_rejects_truncated_media(self):
        wire = b'HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nlarge'
        with mock.patch.object(socket, "getaddrinfo", return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 80))]), mock.patch.object(
            socket, "create_connection", return_value=SocketResponse(wire)
        ):
            with self.assertRaisesRegex(ValueError, "too large"):
                safe_http.request("http://public.example/", max_bytes=4)

    def test_resolve_public_prefers_ipv4_before_ipv6(self):
        fake = [
            (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("2606:4700:3034::1", 443, 0, 0)),
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("104.21.41.102", 443)),
        ]
        with mock.patch.object(socket, "getaddrinfo", return_value=fake):
            _, _, addrs = safe_http.resolve_public("https://public.example/api.php")
        self.assertEqual(addrs, ["104.21.41.102", "2606:4700:3034::1"])

    def test_proxy_upstream_headers_whitelist(self):
        import server
        h_db = server._proxy_upstream_headers("https://img9.doubanio.com/view/photo/s_ratio_poster/public/p1.jpg")
        self.assertEqual(h_db.get("Referer"), "https://movie.douban.com/")
        h_ne = server._proxy_upstream_headers("https://music.163.com/api/v6/playlist/detail?id=1")
        self.assertEqual(h_ne.get("Referer"), "https://music.163.com/")
        h_qq = server._proxy_upstream_headers("https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg")
        self.assertEqual(h_qq.get("Referer"), "https://y.qq.com/")
        h_kw = server._proxy_upstream_headers("http://nmobi.kuwo.cn/mobi.s?f=web")
        self.assertEqual(h_kw.get("User-Agent"), "okhttp/3.10.0")
        h_vod = server._proxy_upstream_headers("https://api.example.invalid/api.php/provide/vod/")
        self.assertNotIn("Referer", h_vod)


if __name__ == "__main__":
    unittest.main()

