"""Runs SQL over PostgreSQL's simple query protocol. Starting psql in the container takes three times as long, and a dump follows every request."""

import socket
import struct


def run(port, database, sql):
    with socket.create_connection(("127.0.0.1", port)) as connection:
        stream = connection.makefile("rb")
        start = b"user\0outpost\0database\0" + database.encode() + b"\0\0"
        connection.sendall(struct.pack("!ii", len(start) + 8, 196608) + start)
        lines, error = [], None
        sent = False
        while True:
            kind = stream.read(1)
            assert kind, f"PostgreSQL closed the connection: {error}"
            body = stream.read(struct.unpack("!i", stream.read(4))[0] - 4)
            if kind == b"E":
                error = body.replace(b"\0", b" ").decode()
                if not sent:
                    raise RuntimeError(error)
            elif kind == b"D":
                count, at, values = struct.unpack("!h", body[:2])[0], 2, []
                for _ in range(count):
                    size = struct.unpack("!i", body[at:at + 4])[0]
                    at += 4
                    values.append("NULL" if size < 0 else body[at:at + size].decode())
                    at += max(size, 0)
                lines.append("|".join(values))
            elif kind == b"Z":
                if error:
                    raise RuntimeError(error)
                if sent:
                    return lines
                query = sql.encode() + b"\0"
                connection.sendall(b"Q" + struct.pack("!i", len(query) + 4) + query)
                sent = True
