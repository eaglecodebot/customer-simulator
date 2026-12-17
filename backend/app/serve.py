"""Listen on both address families for Railway's public and private networks."""
import os
import socket

import uvicorn


def main():
    port = int(os.getenv("PORT", "8000"))
    options = dict(ws_max_size=1048576, access_log=False, workers=1)
    if socket.has_dualstack_ipv6():
        with socket.create_server(("::", port), family=socket.AF_INET6, dualstack_ipv6=True) as listener:
            config = uvicorn.Config("app.main:app", host="::", port=port, **options)
            uvicorn.Server(config).run(sockets=[listener])
    else:
        uvicorn.run("app.main:app", host="0.0.0.0", port=port, **options)


if __name__ == "__main__":
    main()
