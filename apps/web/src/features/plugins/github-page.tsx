import { GithubSection } from "@/features/github/plugins-github";
import { BackToPlugins, PluginColumn } from "./account-page";

/**
 * GitHub's section (W113a, W113b) on its own page under Settings › Plugins, where W120's GitHub
 * row and Connect chip lead: install the app, then each repo it can see and where it is in Files.
 */
export function GithubPluginPage() {
  return (
    <PluginColumn>
      <BackToPlugins />
      <GithubSection />
    </PluginColumn>
  );
}
