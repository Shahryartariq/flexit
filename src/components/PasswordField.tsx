"use client";

import { useId, useState } from "react";
import { useOnLeave } from "@/lib/use-on-return";

/** A password box with a Show/Hide button, for phones and long passwords. */
export function PasswordField({
  label,
  aside,
  hint,
  ...input
}: {
  label: string;
  /** Sits opposite the label, such as a "Forgot password?" link. */
  aside?: React.ReactNode;
  hint?: string;
} & Pick<
  React.ComponentProps<"input">,
  "value" | "onChange" | "autoComplete" | "required" | "minLength"
>) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  useOnLeave(() => setVisible(false));
  return (
    <div className="flex flex-col gap-1.5 text-sm font-semibold">
      <span className="flex items-center justify-between">
        <label htmlFor={id}>{label}</label>
        {aside}
      </span>
      <span className="relative">
        <input
          {...input}
          id={id}
          type={visible ? "text" : "password"}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="field pr-16 font-normal"
        />
        <button
          type="button"
          aria-controls={id}
          onClick={() => setVisible((v) => !v)}
          className="absolute inset-y-0 right-1.5 my-1.5 rounded-lg px-2.5 text-xs text-muted hover:text-ink"
        >
          {visible ? "Hide" : "Show"} <span className="sr-only">{label.toLowerCase()}</span>
        </button>
      </span>
      {hint && (
        <span id={`${id}-hint`} className="text-xs font-normal text-muted">
          {hint}
        </span>
      )}
    </div>
  );
}
