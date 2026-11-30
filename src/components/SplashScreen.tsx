import React from "react";
import { motion } from "motion/react";
import { USER_BRAND_LOGO_PATH } from "./ChatLogo";

interface SplashScreenProps {
  statusText?: string;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ statusText }) => {
  return (
    <motion.div
      key="vn-neo-splash"
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2, ease: "easeOut" } }}
      className="fixed inset-0 z-[100] h-dvh w-screen bg-[#fafafa] dark:bg-[#0b0b0d] text-[#09090b] dark:text-[#f4f4f5] flex flex-col items-center justify-center select-none overflow-hidden"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-col items-center justify-center"
      >
        <img
          src={USER_BRAND_LOGO_PATH}
          alt="VN NEO"
          draggable={false}
          referrerPolicy="no-referrer"
          className="w-28 h-28 sm:w-32 sm:h-32 object-contain select-none mix-blend-multiply dark:invert dark:mix-blend-screen"
        />

        <div className="mt-8 flex flex-col items-center gap-3 min-h-[44px]">
          <div
            className="w-5 h-5 rounded-full border-2 border-black/15 dark:border-white/15 border-t-[#0d0d0d] dark:border-t-white animate-spin"
            aria-label="Loading"
          />
          {statusText && (
            <p className="text-xs font-medium text-[#737373] dark:text-[#8e8e8e]">
              {statusText}
            </p>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
