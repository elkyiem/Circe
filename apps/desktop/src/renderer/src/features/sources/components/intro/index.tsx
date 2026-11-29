import { Button, Menu } from "@pond/ui";
import { useState } from "react";
import { NewSourcePopup } from "@/features/sources/components/new-menu";
import {
  sourceNewMenu,
  useSourceNewMenuOpen,
} from "@/features/sources/state/source-new-menu";
import { BrowserExtensionDialog } from "@/shared/components/browser-extension-dialog";
import { Intro } from "@/shared/components/intro";
import { isBrowserRuntime } from "@/shared/lib/platform";
import { FEATURES, INTRO } from "./content";
import { SourcesPreview } from "./preview";

/** A visiting browser connects through an isolated sign-in window on the host, not the extension. */
const BROWSER_CONNECT_DESCRIPTION =
  "Sign in through an isolated window on the host computer to sync the posts you save there.";

/** Owns the New Source menu while the toolbar is gone, so openSources() still opens it. */
export function SourcesIntro() {
  const menuOpen = useSourceNewMenuOpen();
  const [extensionOpen, setExtensionOpen] = useState(false);
  const browser = isBrowserRuntime();

  return (
    <Intro.Page>
      <Intro.Hero>
        <Intro.Copy>
          <Intro.Title>{INTRO.title}</Intro.Title>
          <Intro.Description>{INTRO.description}</Intro.Description>
          <Intro.Actions>
            <Menu.Root
              open={menuOpen}
              onOpenChange={(next: boolean) => sourceNewMenu.setOpen(next)}
            >
              <Menu.Trigger variant="primary" size="sm">
                New Source
              </Menu.Trigger>
              <NewSourcePopup align="start" />
            </Menu.Root>
            {!browser && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setExtensionOpen(true)}
              >
                Get Extension
              </Button>
            )}
          </Intro.Actions>
        </Intro.Copy>
        <SourcesPreview />
      </Intro.Hero>
      <Intro.Features>
        {FEATURES.map(({ title, description, Icon }) => (
          <Intro.Feature key={title} icon={<Icon />} title={title}>
            {browser && title === "Connect an Account"
              ? BROWSER_CONNECT_DESCRIPTION
              : description}
          </Intro.Feature>
        ))}
      </Intro.Features>
      <BrowserExtensionDialog
        open={extensionOpen}
        onOpenChange={setExtensionOpen}
      />
    </Intro.Page>
  );
}
