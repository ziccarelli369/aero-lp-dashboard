export default function AeroMark({ size = 36 }: { size?: number }) {
  return (
    <img
      className="aero-mark"
      src="/aero-icon.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
    />
  );
}
