// 數字變動時一位一位滾過去。從個位往左編號，位數變多時原本的位子不會整排重跑。
const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

export function RollingNumber({ value, className }: { value: string; className?: string }) {
  const chars = Array.from(value);
  return (
    <span className={`rolling-number${className ? ` ${className}` : ""}`} role="text" aria-label={value}>
      {chars.map((char, i) => {
        const place = chars.length - i;
        return /\d/.test(char) ? (
          <span key={place} className="rolling-number-digit" style={{ ["--digit" as string]: Number(char) }} aria-hidden="true">
            {DIGITS.map(digit => <i key={digit}>{digit}</i>)}
          </span>
        ) : (
          <span key={`${place}${char}`} aria-hidden="true">{char}</span>
        );
      })}
    </span>
  );
}
