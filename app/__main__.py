import argparse
import os

import uvicorn


parser = argparse.ArgumentParser(description="Start the personal WhatsApp workspace")
parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "3000")))
options = parser.parse_args()
uvicorn.run("app.main:create_app", factory=True, host=options.host, port=options.port, proxy_headers=False)
