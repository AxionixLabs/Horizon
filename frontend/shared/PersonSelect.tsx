import { Select, type SelectProps } from "./Select.js";

type PersonSelectProps =
  | Omit<Extract<SelectProps, { multiple: true }>, "searchable" | "selectionUnit">
  | Omit<Exclude<SelectProps, { multiple: true }>, "searchable" | "selectionUnit">;

/** Shared single/multiple person picker with name, pinyin and description search. */
export function PersonSelect(props: PersonSelectProps) {
  return <Select {...props} searchable selectionUnit="人" />;
}
