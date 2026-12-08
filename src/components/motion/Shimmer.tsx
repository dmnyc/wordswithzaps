interface ShimmerProps {
  text: string;
  className?: string;
}

/** Loading text with a light band sweeping across it (pure CSS). */
export function Shimmer({ text, className }: ShimmerProps) {
  return (
    <span className={`t-shimmer${className ? ` ${className}` : ""}`} data-text={text}>
      {text}
    </span>
  );
}

export default Shimmer;
