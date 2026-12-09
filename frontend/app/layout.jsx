import './styles.css';

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://bulkemail.trimuryacorporation.in';
const siteMetadata = {
  metadataBase: new URL(siteUrl),
  alternates: { canonical: '/' },
  openGraph: { images: ['/trimurya-logo.png'], url: siteUrl },
  twitter: { images: ['/trimurya-logo.png'] },
};

export const metadata = {
  ...siteMetadata,
  title: {
    default: 'Trimurya Email Automation | Business Email Platform',
    template: '%s | Trimurya Corporation',
  },
  applicationName: 'Trimurya Email Automation',
  description: 'Manage business contacts, create email campaigns, schedule delivery, and track engagement with Trimurya Corporation’s email automation platform.',
  keywords: [
    'Trimurya Corporation',
    'business email automation',
    'email campaign management',
    'email marketing platform',
    'contact management',
  ],
  icons: {
    icon: '/icon.svg',
    shortcut: '/icon.svg',
    apple: '/icon.svg',
  },
  openGraph: {
    ...siteMetadata.openGraph,
    title: 'Trimurya Email Automation',
    description: 'Business email campaign management by Trimurya Corporation.',
    siteName: 'Trimurya Corporation',
    type: 'website',
  },
  twitter: {
    ...siteMetadata.twitter,
    card: 'summary',
    title: 'Trimurya Email Automation',
    description: 'Business email campaign management by Trimurya Corporation.',
  },
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
