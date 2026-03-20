#!/usr/bin/env python3
import http.server
import ssl
import os
import socketserver

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Serve from dist/ (self-contained build) if it exists
SERVE_DIR = os.path.join(BASE_DIR, 'dist') if os.path.isdir(os.path.join(BASE_DIR, 'dist')) else BASE_DIR
os.chdir(SERVE_DIR)

# Use Tailscale cert (trusted by browsers) if available, else fall back to self-signed
cert_file = os.path.join(BASE_DIR, 'ts-cert.pem') if os.path.exists(os.path.join(BASE_DIR, 'ts-cert.pem')) else os.path.join(BASE_DIR, 'cert.pem')
key_file = os.path.join(BASE_DIR, 'ts-key.pem') if os.path.exists(os.path.join(BASE_DIR, 'ts-key.pem')) else os.path.join(BASE_DIR, 'key.pem')

class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True

server = ThreadedHTTPServer(('0.0.0.0', 8443), http.server.SimpleHTTPRequestHandler)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(cert_file, key_file)
server.socket = ctx.wrap_socket(server.socket, server_side=True)

print(f"HTTPS server running on https://0.0.0.0:8443 (serving: {SERVE_DIR}, cert: {cert_file})")
server.serve_forever()
