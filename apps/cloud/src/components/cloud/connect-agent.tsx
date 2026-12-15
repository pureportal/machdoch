import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SLUG } from "@/contract/shared";

export function ConnectAgent({ origin }: { origin: string }) {
  return (
    <section className="cloud-connection-setup">
      <Field label="MCP URL" htmlFor="mcp-url">
        <Input id="mcp-url" readOnly value={`${origin}/mcp`} />
      </Field>
      <Button asChild>
        <a
          href={`machdoch://integrations/add?integration=${SLUG}&url=${encodeURIComponent(origin)}`}
        >
          Add to Machdoch
        </a>
      </Button>
    </section>
  );
}
