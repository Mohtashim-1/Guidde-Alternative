"use client";

import { Icon } from "./Icon";

export function LogoutButton() {
  return (
    <button
      className="small ghost"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.href = "/login";
      }}
    >
      <Icon name="logout" size={15} /> Sign out
    </button>
  );
}
