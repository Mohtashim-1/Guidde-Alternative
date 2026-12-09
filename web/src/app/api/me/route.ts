import { authenticate } from "@/lib/auth";
import { json, route } from "@/lib/http";

/** Lets the extension check that its token works. */
export const GET = route(async (req: Request) => {
  const { user, workspaceId } = await authenticate(req);
  return json({ user, workspace_id: workspaceId });
});
