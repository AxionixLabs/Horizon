import type { RefObject } from "react";

export interface FileInputProps {
  id: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
  tabIndex?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  resetAfterChange?: boolean;
  onFiles: (files: File[]) => void;
}

/**
 * Shared file selection behavior. Visual pickers can compose this input while
 * keeping their own layout and file processing rules.
 */
export function FileInput({ id, accept, multiple = false, disabled = false, ariaLabel, className, tabIndex, inputRef, resetAfterChange = false, onFiles }: FileInputProps) {
  return <input
    ref={inputRef}
    id={id}
    className={className}
    type="file"
    accept={accept}
    multiple={multiple}
    disabled={disabled}
    tabIndex={tabIndex}
    aria-label={ariaLabel}
    onChange={event => {
      onFiles(Array.from(event.currentTarget.files ?? []));
      if (resetAfterChange) event.currentTarget.value = "";
    }}
  />;
}
