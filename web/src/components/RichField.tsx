"use client";

import { useEffect, useRef, useState } from "react";
import { Rich } from "./Rich";

/**
 * Shows text with **bold** rendered; click to edit the raw text (bold stays as **…**).
 * Saves through onChange on every keystroke (the caller debounces).
 */
export function RichField({
  value,
  onChange,
  placeholder,
  variant,
  multiline = false,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  variant: "title" | "desc";
  multiline?: boolean;
  label: string;
}) {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);

  useEffect(() => {
    if (!editing || !ref.current) return;
    const el = ref.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    if (multiline) autosize(el);
  }, [editing, multiline]);

  if (!editing) {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={`Edit ${label}`}
        className={`rich-field ${variant} ${value.trim() ? "" : "empty"}`}
        onClick={() => setEditing(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setEditing(true);
          }
        }}
      >
        {value.trim() ? <Rich text={value} /> : placeholder}
      </div>
    );
  }
  const common = {
    ref,
    "aria-label": label,
    className: `rich-input ${variant}`,
    value,
    placeholder,
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement & HTMLInputElement>) => {
      onChange(e.target.value);
      if (multiline) autosize(e.target);
    },
    onBlur: () => setEditing(false),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Escape" || (e.key === "Enter" && !multiline)) (e.target as HTMLElement).blur();
    },
  };
  return multiline ? <textarea rows={2} {...common} /> : <input {...common} />;
}

export function autosize(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + 2}px`;
}
