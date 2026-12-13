import { Toggle, ToggleGroup } from "@pond/ui";
import { useTagGroups } from "../state/tag-groups";
import { intentSet } from "./intent";
import styles from "./styles.module.css";

/**
 * One optional intent for the Saves a form creates. Pressing the chosen
 * pill again clears it, so no intent stays the default.
 */
export function IntentPicker({
  value,
  onValueChange,
  disabled,
}: {
  value: string | null;
  onValueChange: (value: string | null) => void;
  disabled?: boolean;
}) {
  const { choices } = intentSet(useTagGroups());
  return (
    <fieldset className={styles.root} disabled={disabled}>
      <legend className={styles.legend}>Intent</legend>
      <ToggleGroup
        variant="pills"
        aria-label="Intent"
        className={styles.choices}
        disabled={disabled}
        value={value ? [value] : []}
        onValueChange={([next]) => onValueChange(next ?? null)}
      >
        {choices.map((choice) => (
          <Toggle key={choice} type="button" size="sm" value={choice}>
            {choice}
          </Toggle>
        ))}
      </ToggleGroup>
    </fieldset>
  );
}
