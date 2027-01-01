import { ToastProvider } from "@/components/cloud/toast";
import { requireCloudWorkspace } from "@/server/cloud/page-auth";

export default async function RemoteClientLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireCloudWorkspace();
  return (
    <ToastProvider>
      <div className="cloud-remote-surface">{children}</div>
    </ToastProvider>
  );
}
