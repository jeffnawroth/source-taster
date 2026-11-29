# SPDX-License-Identifier: AGPL-3.0-or-later
# ZAP Baseline hook (ADR-0015, #266), loaded with `--hook /zap/wrk/hook.py`.
#
# The baseline spiders the built web app. This hook adds the API surface by
# importing the committed OpenAPI contract (still passive: ZAP requests each
# imported operation once, without credentials, and analyses the responses),
# and records which URLs ZAP actually reached so scripts/security-scans.ts can
# refuse a scan that saw too little. It never starts an active scan.
import json
import os
import re
from urllib.parse import urlparse

_target = os.environ.get("ZAP_TARGET", "")


def zap_started(zap, target):
    global _target
    _target = target
    result = zap.openapi.import_file("/zap/wrk/openapi.json", target)
    print("openapi import result: %s" % (result,))


def zap_pre_shutdown(zap):
    urls = zap.core.urls(baseurl=_target)
    operations = [u for u in urls if re.match(r"^/v\d+/", urlparse(u).path)]
    with open("/zap/wrk/coverage.json", "w") as handle:
        json.dump({"target": _target, "urls": urls, "openapi": operations}, handle)
