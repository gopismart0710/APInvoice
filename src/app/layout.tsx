import './globals.css';

export const metadata = { title: 'TInvoice — Trustline', description: 'AP invoice extraction' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
