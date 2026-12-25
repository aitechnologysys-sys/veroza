export default function Loading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="mx-auto flex w-full max-w-[1346px] flex-col gap-[8px] p-[12px] motion-safe:animate-pulse"
    >
      <div className="min-h-[80px] rounded-[12px] bg-newBgColorInner" />
      <div className="flex flex-col gap-[16px] bg-newBgColorInner p-[26px]">
        <div className="h-[34px] w-[45%] rounded-[8px] bg-newBgLineColor" />
        <div className="h-[16px] w-[80%] rounded-[8px] bg-newBgLineColor" />
        <div className="h-[16px] w-[65%] rounded-[8px] bg-newBgLineColor" />
        <div className="h-[260px] w-full rounded-[10px] bg-newBgLineColor" />
      </div>
    </div>
  );
}
