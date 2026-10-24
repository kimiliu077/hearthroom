import "./globals.css";
export const metadata={title:"CommonRoom",description:"A shared room for friends, family, memories, and plans.",manifest:"/manifest.webmanifest"};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
