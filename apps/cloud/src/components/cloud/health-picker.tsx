import {
  projectHealthLabels,
  projectHealths,
  type ProjectHealth,
} from "@/lib/cloud-project-update-contract";
import { Segmented } from "@/components/ui/segmented";

const options = projectHealths.map((value) => ({
  value,
  label: projectHealthLabels[value],
  icon: <span className="cloud-health-dot" data-health={value} />,
}));

export function HealthPicker({
  value,
  onChange,
}: {
  value: ProjectHealth;
  onChange: (value: ProjectHealth) => void;
}) {
  return (
    <Segmented
      label="Health"
      value={value}
      options={options}
      onChange={onChange}
    />
  );
}
