const PAGE_URL = 'https://www.dnb.de/DE/Benutzung/Leipzig/leipzig_node.html';

export async function scrapeNationalbibliothek() {
    try {
        // Die DNB-Seite blockt Headless Chrome mit HTTP 403. Ein normaler
        // HTTP-Abruf mit einfachem User-Agent funktioniert dagegen zuverlässig.
        const response = await fetch(PAGE_URL, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            redirect: 'follow'
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const html = await response.text();
        const match = html.match(/href=["']([^"']*speiseplan[^"']*\.pdf[^"']*)["']/i);

        if (!match) {
            console.warn('Nationalbibliothek: No PDF link found');
            return {};
        }

        const pdfUrl = new URL(match[1].replace(/&amp;/g, '&'), PAGE_URL).href;
        console.log('Nationalbibliothek: Found PDF URL:', pdfUrl);

        const { execSync } = await import('child_process');

        const pythonCandidates = [
            'python3',
            'python',
            '/Library/Developer/CommandLineTools/usr/bin/python3',
            '/usr/bin/python3',
            '/opt/homebrew/bin/python3'
        ];

        let pythonCmd = null;
        for (const cmd of pythonCandidates) {
            try {
                execSync(`${cmd} -c "import pdfplumber"`, { stdio: 'ignore' });
                pythonCmd = cmd;
                break;
            } catch {
                // Ignore
            }
        }

        if (!pythonCmd) {
            console.warn('Nationalbibliothek: Could not find Python with pdfplumber');
            return {};
        }

        const { fileURLToPath } = await import('url');
        const { dirname, join } = await import('path');
        const { execSync: exec } = await import('child_process');

        const __filename = fileURLToPath(import.meta.url);
        const __dirname = dirname(__filename);
        const scriptPath = join(__dirname, 'nationalbibliothek.py');

        const resultBuffer = exec(`${pythonCmd} "${scriptPath}" "${pdfUrl}"`);
        const resultRaw = resultBuffer.toString().trim();

        try {
            const menuData = JSON.parse(resultRaw);
            if (menuData.error) {
                console.warn('Nationalbibliothek python error:', menuData.error);
                return {};
            }
            return menuData;
        } catch {
            console.warn('Nationalbibliothek: Failed to parse output:', resultRaw.substring(0, 100));
            return {};
        }

    } catch (error) {
        console.warn('Nationalbibliothek scraper error:', error.message);
        return {};
    }
}
