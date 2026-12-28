#!/usr/bin/env python3
"""Write $FORM_KEY into settings.yml on a CI runner (.github/workflows/checks.yml). Never commit the result.

Fails on an empty key or a missing form_key field, so a publish can never go out with a keyless form. The key is
public (it ends up in the built HTML); only its length is printed.
"""

import os
import pathlib
import re

key = os.environ.get("FORM_KEY", "")
assert key, "form anahtari tanimsiz (FORM_KEY / PORTAL_TOKEN sırrı yok)"
path = pathlib.Path("settings.yml")
# subn + assert: if the field is renamed, stop here instead of building with an empty key.
text, count = re.subn(r'form_key:\s*"[^"]*"', lambda _: 'form_key: "' + key + '"', path.read_text(encoding="utf-8"), count=1)
assert count == 1, "settings.yml icinde form_key alani bulunamadi"
path.write_text(text, encoding="utf-8")
print("hazir form_key=%d karakter" % len(key))
