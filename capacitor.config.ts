import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pdfreadermaker.app',
  appName: 'PDF Reader & Maker',
  webDir: 'dist',
  // MainActivity.java places the page around the system bars and keyboard.
  plugins: { SystemBars: { insetsHandling: 'disable' } }
};

export default config;
