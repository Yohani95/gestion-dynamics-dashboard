import { NextRequest, NextResponse } from "next/server";
import {
  clearAdminSessionCookie,
  getAdminSessionFromRequest,
  getAuthProvider,
  hydrateLocalSessionFromDatabase,
  setAdminSessionCookie,
  toPublicSession,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

function sameSessionPermissions(
  left: { role: string; permissions: string[] },
  right: { role: string; permissions: string[] },
) {
  const a = [...left.permissions].sort().join("|");
  const b = [...right.permissions].sort().join("|");
  return left.role === right.role && a === b;
}

export async function GET(request: NextRequest) {
  const rawSession = await getAdminSessionFromRequest(request);

  if (getAuthProvider() === "windows") {
    return NextResponse.json({
      success: true,
      ...toPublicSession(rawSession),
    });
  }

  if (!rawSession) {
    return NextResponse.json({
      success: true,
      ...toPublicSession(null),
    });
  }

  try {
    const session = await hydrateLocalSessionFromDatabase(rawSession);
    if (!session) {
      const response = NextResponse.json({
        success: true,
        ...toPublicSession(null),
      });
      clearAdminSessionCookie(response);
      return response;
    }

    const response = NextResponse.json({
      success: true,
      ...toPublicSession(session),
    });
    if (!sameSessionPermissions(rawSession, session)) {
      setAdminSessionCookie(response, session);
    }
    return response;
  } catch {
    return NextResponse.json({
      success: true,
      ...toPublicSession(rawSession),
    });
  }
}
