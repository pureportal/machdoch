import { initializeInstallCommands } from "./install-commands";

initializeInstallCommands();

for (const link of document.querySelectorAll<HTMLAnchorElement>(
  "a[data-locale]",
))
  link.addEventListener("click", () =>
    localStorage.setItem("machdoch.landing.locale", link.dataset.locale!),
  );
