/** Centered card for the screens shown without the sidebar. */
export function AuthCard({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="card flex w-full max-w-sm flex-col gap-4">
        <div className="flex items-center gap-2 text-lg font-bold">
          <span aria-hidden>🌱</span> Beanstalk
        </div>
        {title && <h1 className="font-semibold">{title}</h1>}
        {children}
      </div>
    </div>
  );
}
