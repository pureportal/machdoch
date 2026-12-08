set -eu
if git grep -n -I -i -P "\bstripe\b|@paddle/|[\"'@/]googleapis[\"'/@]|androidpublisher|steam_\w*(publisher|web_?api)_key" -- . ':!docs' ':!scripts/check-payment-providers.sh'; then
  echo "Payment provider code and store keys belong in PurePortal Account." >&2
  exit 1
fi
