import { Bar, BarChart, XAxis } from "recharts";
import { ChartContainer } from "@/components/ui/chart";

export default function SampleChart() {
  return (
    <ChartContainer
      className="h-48 w-full"
      config={{ reports: { label: "Reports", color: "var(--primary)" } }}
    >
      <BarChart
        data={[
          { source: "Web", reports: 12 },
          { source: "RSS", reports: 7 },
          { source: "Other", reports: 4 },
        ]}
      >
        <XAxis dataKey="source" />
        <Bar dataKey="reports" fill="var(--color-reports)" />
      </BarChart>
    </ChartContainer>
  );
}
