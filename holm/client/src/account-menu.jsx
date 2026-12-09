import React, { useEffect, useId, useRef, useState } from "react";

function Avatar({ member }) {
  const [failedPicture, setFailedPicture] = useState(null);
  if (member?.picture && failedPicture !== member.picture) {
    return (
      <img
        src={member.picture}
        alt=""
        onError={() => setFailedPicture(member.picture)}
      />
    );
  }
  const initial = Array.from(member?.name?.trim() ?? "")[0];
  if (initial)
    return <span aria-hidden="true">{initial.toLocaleUpperCase()}</span>;
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="8" r="3.25" />
      <path d="M5 20v-1a7 7 0 0 1 14 0v1" />
    </svg>
  );
}

export function AccountMenu({ member, status, error, children }) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef(null);
  const trigger = useRef(null);
  const panelId = useId();
  const label = member?.name ? `Account: ${member.name}` : "Account menu";

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event) => {
      if (!wrapper.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  return (
    <div
      className="workspace-account"
      ref={wrapper}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setOpen(false);
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape" && !event.defaultPrevented) {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        className="workspace-avatar"
        type="button"
        ref={trigger}
        aria-label={error ? `${label} (collection error)` : label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        <Avatar member={member} />
        {error && (
          <span className="workspace-avatar-warning" aria-hidden="true">
            !
          </span>
        )}
      </button>
      <section
        className="workspace-account-panel"
        id={panelId}
        aria-label="Account and collections"
        hidden={!open}
      >
        <div className="workspace-account-heading">
          {member?.name || (member ? "Signed in" : "Guest")}
        </div>
        {status !== "Collections synced" && (
          <p className="workspace-account-status">{status}</p>
        )}
        {error && <p className="workspace-alert">{error}</p>}
        {children}
      </section>
      <span className="workspace-sr-only" role="alert">
        {error}
      </span>
      <span className="workspace-sr-only" role="status">
        {status}
      </span>
    </div>
  );
}
