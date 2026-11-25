import { column, gutter } from "@/lib/ui";

function ComingSoon() {
  return (
    <span className="flex h-[22px] items-center rounded-sm border border-border bg-background px-2 text-[12px]/4 font-medium text-muted-foreground">
      Coming soon
    </span>
  );
}

function DeviceText({ title, body, soon }: { title: string; body: string; soon?: boolean }) {
  return (
    <div className="flex flex-col gap-1 lg:gap-1.5">
      <h3 className="flex items-center gap-2.5">
        <span className="text-[20px]/[26px] font-semibold tracking-[-0.02em] text-foreground lg:text-[20px]/[28px]">
          {title}
        </span>
        {soon ? <ComingSoon /> : null}
      </h3>
      <p className="text-[16px]/6 text-muted-foreground">{body}</p>
    </div>
  );
}

const windowShadow = "rounded-xl shadow-[0_16px_40px_#0e0f1214,0_0_0_1px_#0e0f121a]";

/** "Everywhere you work" (L01, L02): the web app, the desktop app and the phone app. */
export function Everywhere() {
  return (
    <section
      id="everywhere"
      aria-labelledby="everywhere-title"
      className={`bg-cream pt-20 pb-[88px] lg:py-36 ${gutter}`}
    >
      <div className={`${column} flex flex-col gap-8 lg:gap-16`}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
          <h2
            id="everywhere-title"
            className="text-[36px]/[40px] font-bold tracking-[-0.03em] text-foreground lg:text-[48px]/[52px]"
          >
            Everywhere you work
          </h2>
          <p className="text-[16px]/6 text-muted-foreground lg:w-[440px] lg:shrink-0 lg:text-[18px]/7">
            One workspace in the browser, on your computer and on your phone. The web app comes first.
          </p>
        </div>

        <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="flex min-w-0 flex-col gap-4 lg:w-[440px] lg:shrink lg:gap-7 lg:pt-[100px]">
            <picture className="block min-w-0">
              <source media="(min-width: 520px)" srcSet="/images/device-web.webp 2x" width={440} height={300} />
              <img
                src="/images/device-web-phone.webp"
                srcSet="/images/device-web-phone.webp 2x"
                width={358}
                height={260}
                loading="lazy"
                alt="Otterflo in a browser tab at otterflo.com/northwind, with the Files panel and a chat where Claude Code, working for Priya, waits to send 3 emails."
                className={`h-auto max-w-full max-sm:w-full ${windowShadow}`}
              />
            </picture>
            <DeviceText title="Web" body="The whole workbench in a browser tab. Nothing to install." />
          </div>

          <div className="flex min-w-0 flex-col gap-4 lg:w-[440px] lg:shrink lg:gap-7 lg:pt-[100px]">
            <picture className="block min-w-0">
              <source media="(min-width: 520px)" srcSet="/images/device-desktop.webp 2x" width={440} height={300} />
              <img
                src="/images/device-desktop-phone.webp"
                srcSet="/images/device-desktop-phone.webp 2x"
                width={358}
                height={260}
                loading="lazy"
                alt="A file window with Northwind in its Locations list, showing the workspace's folders: customer data, customer success, development, marketing and sales."
                className={`h-auto max-w-full max-sm:w-full ${windowShadow}`}
              />
            </picture>
            <DeviceText
              title="Desktop"
              soon
              body="Mounts the workspace as a folder, so every app on your computer can open it."
            />
          </div>

          <div className="flex min-w-0 flex-col gap-4 lg:w-[300px] lg:shrink-0 lg:gap-7">
            <div className="flex justify-center pt-2 lg:justify-start lg:pt-0">
              <img
                src="/images/device-phone.webp"
                srcSet="/images/device-phone.webp 2x"
                width={200}
                height={400}
                loading="lazy"
                alt="A phone showing the churn-watch channel, where Claude Code, working for Priya, asks: Send 3 emails? From Priya's Gmail, with Deny and Allow once buttons."
                className="h-auto rounded-[40px] shadow-[0_16px_40px_#0e0f121a,0_0_0_1px_#0e0f121f]"
              />
            </div>
            <DeviceText title="Phone" soon body="Follow agents and answer approvals wherever you are." />
          </div>
        </div>
      </div>
    </section>
  );
}
