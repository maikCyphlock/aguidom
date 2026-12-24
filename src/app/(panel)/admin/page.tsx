import AdminApp from "@/components/admin/AdminApp";

// La dirección y la clave pública las pone Amplify en cada despliegue.
export const dynamic = "force-dynamic";

export default function AdminPage() {
  const url = process.env.AMPLIFY_BACKEND_URL;
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;

  if (!url || !key) {
    return (
      <main className="adm-login">
        <h1>Panel sin conectar</h1>
        <p className="adm-muted">
          Este despliegue no tiene la base de datos de Amplify. Faltan AMPLIFY_BACKEND_URL y
          AMPLIFY_BACKEND_PUBLISHABLE_KEY.
        </p>
      </main>
    );
  }
  return <AdminApp url={url} publishableKey={key} />;
}
