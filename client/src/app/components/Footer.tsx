import { useExtracted } from "next-intl";
import { useWhiteLabel } from "../../hooks/useIsWhiteLabel";

interface FooterProps {
  disabled?: boolean;
}

export function Footer({ disabled = false }: FooterProps) {
  const { isWhiteLabel } = useWhiteLabel();
  const t = useExtracted();
  if (disabled || isWhiteLabel) {
    return null;
  }

  return (
    <footer className="border-t border-neutral-200 dark:border-neutral-850 bg-neutral-50 dark:bg-neutral-900">
      <div className="max-w-[1100px] mx-auto px-4 py-4 flex items-center justify-center text-xs text-neutral-500 dark:text-neutral-400">
        <a
          href="https://github.com/Wolframko/rybbit"
          target="_blank"
          rel="noopener noreferrer"
          className="hover:text-neutral-900 dark:hover:text-white transition-colors"
        >
          {t("Based on Rybbit GNU AGPL-3.0")}
        </a>
      </div>
    </footer>
  );
}
