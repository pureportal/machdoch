import { redirect } from "next/navigation";

export default function Page(): never {
  redirect("/cloud/sign-in");
}
