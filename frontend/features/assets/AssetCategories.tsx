import { CategoryArt } from "./CategoryArt.js";
import { AssetIcon } from "./AssetIcon.js";
import { ASSET_CATEGORY_OPTIONS, type AssetCategory } from "./phone-loan-api.js";

const categories = [{ value: "all", label: "全部资产" } as const, ...ASSET_CATEGORY_OPTIONS];

export function AssetCategories({ selected, onChange }: {
  selected: AssetCategory[];
  onChange: (values: AssetCategory[]) => void;
}) {
  function toggle(value: AssetCategory | "all") {
    if (value === "all") return onChange([]);
    const next = selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value];
    onChange(next.length === ASSET_CATEGORY_OPTIONS.length ? [] : next);
  }

  return <div className="assets-categories" role="group" aria-label="资产类别，可多选">
    {categories.map(({ value, label }) => {
      const active = value === "all" ? !selected.length : selected.includes(value);
      return <button type="button" key={value} data-category={value} aria-pressed={active}
        className="assets-category" aria-label={label} onClick={() => toggle(value)}>
        <span className="assets-category-mark" aria-hidden="true">{active && <AssetIcon name="check" />}</span>
        <span>{label}</span>
        <CategoryArt category={value} />
      </button>;
    })}
  </div>;
}
