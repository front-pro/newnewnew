import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Home from "../../page";
import { currentUser, readStore } from "../../api/auth/_lib";

export const instant = false;

export default async function AdminRoute() {
  const token = (await cookies()).get("kt_session")?.value || "";
  const request = new Request("http://localhost/admin", { headers: { cookie: `kt_session=${encodeURIComponent(token)}` } });
  const user = await currentUser(request, await readStore());
  if (!user || user.role !== "admin") redirect("/?page=users");
  return <Home />;
}
