package ro.opentb.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;

/**
 * Downloads an update's APK so that nothing already received is fetched
 * twice: a dropped connection resumes, and so does a later attempt at the
 * same APK, after a cancel, an error or the app being closed. A note next
 * to the file says which APK it is the beginning of. No Android classes
 * here, so it can be tried on any computer.
 */
final class ApkDownload {
    interface Progress {
        void at(long got, long total);
        boolean cancelled();
    }

    /** The file arrived whole but isn't the APK that was asked for. */
    static final class Corrupt extends Exception {}
    /** The phone hasn't enough free space; `needed` bytes would do. */
    static final class NoSpace extends Exception {
        final long needed;
        NoSpace(long needed) { this.needed = needed; }
    }

    private static final int TRIES = 6;   // in a row without a single new byte
    static long waitMs = 2000;            // before the second try, longer after each

    private ApkDownload() {}

    /** `size` 0 and `sha256` null when not known; `id` names the APK either way. */
    static void fetch(String url, long size, String sha256, String id, File to, Progress p) throws Exception {
        File note = note(to);
        if (!id.equals(read(note)) || (size > 0 && to.length() > size)) {
            to.delete();
            Files.write(note.toPath(), id.getBytes(StandardCharsets.UTF_8));
        }
        // The rest of the download, then the installer's own copy of it.
        long needed = size > 0 ? 2 * size - to.length() + (20L << 20) : 0;
        long free = to.getAbsoluteFile().getParentFile().getUsableSpace();
        if (needed > 0 && free > 0 && free < needed) throw new NoSpace(needed);

        long total = size;
        int failed = 0;
        while (total <= 0 || to.length() < total) {
            if (p.cancelled()) throw new IOException("cancelled");
            long have = to.length();
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setRequestProperty("User-Agent", "OpenTB-Android");
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
            try {
                int code = c.getResponseCode();
                boolean resumed = have > 0 && code == 206;
                if (code != 200 && !resumed) {
                    if (code == 416) to.delete();   // nothing after what we have: start over
                    throw new IOException("HTTP " + code);
                }
                long got = resumed ? have : 0;       // or the server sent it all again
                long length = c.getContentLengthLong();
                if (total <= 0 && length > 0) total = got + length;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(to, resumed)) {
                    byte[] buf = new byte[65536];
                    long shown = -1;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (p.cancelled()) throw new IOException("cancelled");
                        out.write(buf, 0, n);
                        got += n;
                        if (shown < 0 || got - shown >= 256 * 1024) { shown = got; p.at(got, total); }
                    }
                }
                if (total <= 0) break;   // the server never said how long it is
                if (to.length() < total) throw new IOException("connection dropped");
            } catch (IOException e) {
                if (p.cancelled()) throw e;
                // A bad line that still brings something isn't given up on.
                failed = to.length() > have ? 1 : failed + 1;
                if (failed >= TRIES) throw e;
                Thread.sleep(waitMs * failed);
            } finally {
                c.disconnect();
            }
        }
        if (sha256 != null ? !sha256.equalsIgnoreCase(sha256(to)) : to.length() < 1_000_000) {
            forget(to);
            throw new Corrupt();
        }
    }

    /** Drops the file and its note (installed, or damaged). */
    static void forget(File to) {
        to.delete();
        note(to).delete();
    }

    private static File note(File to) { return new File(to.getPath() + ".id"); }

    private static String read(File f) {
        try { return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8); } catch (IOException e) { return ""; }
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }
}
