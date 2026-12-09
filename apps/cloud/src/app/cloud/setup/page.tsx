import { AuthFrame } from "@/components/cloud/auth-frame";
import { CloudSetup } from "@/components/cloud/cloud-auth";

export default function SetupPage() {
  return (
    <AuthFrame>
      <CloudSetup />
    </AuthFrame>
  );
}
