"use client";
import { Area, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Forecast, StockStatus } from "@/lib/types.ts";
import { addDays } from "@/lib/util.ts";

interface Props {
  history: number[];
  forecast: Forecast;
  status: StockStatus;
  today: string;
  leadTimeDays: number;
}

export default function ForecastChart({ history, forecast, status, today, leadTimeDays }: Props) {
  const past = 42,
    ahead = Math.min(60, Math.max(30, status.daysOfStock + 10));
  const rows: Record<string, number | string | [number, number] | null>[] = [];
  for (let i = past; i >= 1; i--) {
    rows.push({ day: addDays(today, -i).slice(5), actual: history[history.length - i], forecast: null, band: null, stock: null });
  }
  let stock = status.onHand;
  for (let h = 0; h < ahead; h++) {
    rows.push({
      day: addDays(today, h).slice(5),
      actual: null,
      forecast: +forecast.daily[h].toFixed(1),
      band: [+forecast.lower[h].toFixed(1), +forecast.upper[h].toFixed(1)],
      stock: Math.max(0, Math.round(stock)),
    });
    stock -= forecast.daily[h];
  }
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
        <CartesianGrid stroke="#e2e8f0" vertical={false} />
        <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#64748b" }} interval={13} tickLine={false} />
        <YAxis yAxisId="d" tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} />
        <YAxis yAxisId="s" orientation="right" tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} />
        <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Area yAxisId="d" dataKey="band" name="80% range" stroke="none" fill="#bfdbfe" fillOpacity={0.6} isAnimationActive={false} />
        <Line yAxisId="d" dataKey="actual" name="Daily use" stroke="#475569" dot={false} strokeWidth={1.5} isAnimationActive={false} />
        <Line yAxisId="d" dataKey="forecast" name="Forecast use" stroke="#2563eb" dot={false} strokeWidth={2} isAnimationActive={false} />
        <Line
          yAxisId="s"
          dataKey="stock"
          name="Projected stock"
          stroke="#dc2626"
          strokeDasharray="5 3"
          dot={false}
          strokeWidth={2}
          isAnimationActive={false}
        />
        <ReferenceLine yAxisId="d" x={today.slice(5)} stroke="#0f172a" label={{ value: "today", fontSize: 11, position: "top" }} />
        {status.stockoutDate && status.daysOfStock < ahead && (
          <ReferenceLine
            yAxisId="d"
            x={status.stockoutDate.slice(5)}
            stroke="#dc2626"
            label={{ value: "stock-out", fontSize: 11, fill: "#dc2626", position: "insideTopRight" }}
          />
        )}
        {leadTimeDays < ahead && (
          <ReferenceLine
            yAxisId="d"
            x={addDays(today, leadTimeDays).slice(5)}
            stroke="#94a3b8"
            strokeDasharray="2 2"
            label={{ value: "new order lands", fontSize: 10, fill: "#64748b", position: "insideBottomRight" }}
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
