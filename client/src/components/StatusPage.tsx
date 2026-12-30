type StatusPageProps = {
  title: string;
  message: string;
};

/** A full page for dead ends, with a way back to something useful. */
export default function StatusPage({ title, message }: StatusPageProps) {
  return (
    <div className="centered-screen">
      <div className="status-card">
        <h1>{title}</h1>
        <p>{message}</p>
        <a className="status-action" href="/">
          Make a map
        </a>
      </div>
    </div>
  );
}
