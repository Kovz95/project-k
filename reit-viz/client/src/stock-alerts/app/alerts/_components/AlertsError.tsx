// Ported from stockalert/apps/ui/web/app/alerts/_components/AlertsError.tsx (the Next UI, deleted in P8 Step 5).
type AlertsErrorProps = {
  message: string;
};

export function AlertsError({ message }: AlertsErrorProps) {
  return (
    <div className="flex items-center justify-center min-h-[400px]">
      <div className="text-destructive">Failed to load alerts: {message}</div>
    </div>
  );
}
