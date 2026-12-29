"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

const storageKey = "machdoch.cloud.settings-return";
const initialHref = "/cloud/issues";

export function useSettingsReturn(): string {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [href, setHref] = useState(initialHref);
  useEffect(() => {
    if (pathname.startsWith("/cloud/settings")) {
      setHref(sessionStorage.getItem(storageKey) ?? initialHref);
      return;
    }
    sessionStorage.setItem(storageKey, `${pathname}${search && `?${search}`}`);
  }, [pathname, search]);
  return href;
}
