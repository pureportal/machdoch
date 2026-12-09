import { AuthFrame } from "@/components/cloud/auth-frame";
import { CloudSignInAction } from "@/components/cloud/cloud-auth";

export default function SignInActionPage() {
  return (
    <AuthFrame>
      <CloudSignInAction />
    </AuthFrame>
  );
}
