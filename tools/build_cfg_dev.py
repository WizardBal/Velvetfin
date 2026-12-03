"""Mount the plugin's dashboard page in an overlay for a visual check, with save mocked out.

Usage (from the repository root): python tools/build_cfg_dev.py, then paste the contents of
deliver/cfg-dev.js into the devtools console on a signed-in Jellyfin page.
Saves go to window.__mqSaved; window.__mqRestoreApi() puts the real API calls back.
"""
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]  # repository root
OUT = ROOT / "deliver" / "cfg-dev.js"
html = (ROOT / "plugin" / "src" / "Jellyfin.Plugin.Velvetfin" / "Configuration" / "configPage.html").read_text(encoding="utf-8")
body = re.search(r"<body>\s*(.*)\s*</body>", html, re.S).group(1)
script = re.search(r'<script type="text/javascript">(.*?)</script>', body, re.S).group(1)
markup = re.sub(r'<script type="text/javascript">.*?</script>', "", body, flags=re.S)
defaults = {
    "ThemeEnabled": True, "AllowUserThemeOptOut": True, "AccentColor": "#e50914", "Background": "graphite", "PlayButton": "white",
    "CornerRadius": 14, "HoverScalePercent": 106, "CardTitlesAlways": True, "DetailsHeroHeight": 72, "GlassBlur": 24,
    "GlassOpacityPercent": 62, "BackdropShadePercent": 90, "Font": "inter", "HomeEnabled": True, "AllowUserHomeOptOut": True,
    "HeroSource": "auto", "HeroCollection": "", "HeroTag": "", "HeroCount": 7, "HeroSeconds": 9,
    "Rows": "continue,recent,latestMovies,latestShows,services,because,mylist,rewatch,gems,decades,genres,libraries",
    "ServiceStyle": "bar", "AllowUserLook": True, "DefaultHiddenLibraries": "", "ConfigVersion": 3, "EnglishLogos": False, "EnglishLogosSkipLibraries": ""
}
out = """(function () {
  var old = document.getElementById('mq-cfg-overlay'); if (old) old.remove();
  window.__mqSaved = null;
  var cfg = %s;
  var realGet = ApiClient.getPluginConfiguration, realUpd = ApiClient.updatePluginConfiguration;
  ApiClient.getPluginConfiguration = function () { return Promise.resolve(JSON.parse(JSON.stringify(window.__mqSaved || cfg))); };
  ApiClient.updatePluginConfiguration = function (id, c) { window.__mqSaved = c; return Promise.resolve({}); };
  window.__mqRestoreApi = function () { ApiClient.getPluginConfiguration = realGet; ApiClient.updatePluginConfiguration = realUpd; };
  var o = document.createElement('div');
  o.id = 'mq-cfg-overlay';
  o.style.cssText = 'position:fixed;inset:0;z-index:99980;overflow:auto;background:rgb(16,16,20);padding:70px 40px';
  o.innerHTML = %s;
  document.body.appendChild(o);
  (0, eval)(%s);
  o.querySelector('#velvetfinConfigPage').dispatchEvent(new CustomEvent('pageshow'));
})();
""" % (json.dumps(defaults), json.dumps(markup), json.dumps(script))
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(out, encoding="utf-8", newline="\n")
print(OUT, OUT.stat().st_size, "bytes")
