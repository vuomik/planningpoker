import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'Planning Poker - Real-Time Agile Scrum Estimation Tool',
  description: 'A light, serverless, and privacy-conscious team estimation utility. Conduct planning poker sessions in real-time with zero database logs, absolute security, and zero tracking.',
  keywords: 'agile estimation, planning poker, scrum planning, story points, team velocity, serverless estimation, developer tools',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  )
}
