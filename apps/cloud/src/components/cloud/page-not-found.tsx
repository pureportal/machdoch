import { SearchX } from "lucide-react";

export function PageNotFound() {
  return (
    <div className="cloud-empty">
      <SearchX aria-hidden="true" />
      <p>Page not found.</p>
    </div>
  );
}
