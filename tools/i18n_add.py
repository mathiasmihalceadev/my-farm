"""Add i18n keys to ro.json and en.json: python3 tools/i18n_add.py keys.json  (keys.json: {key: [ro, en]})."""
import json, sys
new = json.load(open(sys.argv[1]))
for i, lang in enumerate(['ro', 'en']):
    p = f'src/i18n/{lang}.json'
    d = json.load(open(p))
    for k, v in new.items():
        d[k] = v[i]
    open(p, 'w').write(json.dumps(d, indent=2, ensure_ascii=False) + '\n')
