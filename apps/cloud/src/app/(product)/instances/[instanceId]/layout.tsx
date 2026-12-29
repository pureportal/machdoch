import { requireCloudWorkspace } from "@/server/cloud/page-auth";

export default async function RemoteClientLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireCloudWorkspace();
  return <div className="cloud-remote-surface">{children}</div>;
}
