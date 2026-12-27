package ch.duartesantos.opengym;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInput;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.zip.GZIPInputStream;

final class ApkDelta {
    static final int MAX_SIZE = 1 << 30;
    private static final int BUFFER = 65536;

    private static byte[] digest(File file) throws IOException {
        MessageDigest md;
        try {
            md = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new AssertionError(e);
        }
        byte[] buf = new byte[BUFFER];
        try (FileInputStream in = new FileInputStream(file)) {
            for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
        }
        return md.digest();
    }

    static void verify(File file, String expected) throws IOException {
        if (expected == null || !expected.matches("[0-9a-f]{64}")) throw new IOException("Missing SHA-256");
        StringBuilder hex = new StringBuilder();
        for (byte b : digest(file)) hex.append(String.format("%02x", b));
        if (!expected.contentEquals(hex)) throw new IOException("SHA-256 mismatch");
    }

    private static void transfer(DataInput in, OutputStream out, byte[] buf, int count) throws IOException {
        while (count > 0) {
            int n = Math.min(count, buf.length);
            in.readFully(buf, 0, n);
            out.write(buf, 0, n);
            count -= n;
        }
    }

    static void apply(File installed, File patch, File target, int size) throws IOException {
        if (size <= 0 || size > MAX_SIZE) throw new IOException("Invalid APK size");
        try (FileInputStream file = new FileInputStream(patch);
             DataInputStream in = new DataInputStream(new BufferedInputStream(new GZIPInputStream(file, BUFFER)));
             RandomAccessFile base = new RandomAccessFile(installed, "r")) {
            if (in.readInt() != 0x4f474431) throw new IOException("Unsupported patch");
            byte[] hash = new byte[32];
            in.readFully(hash);
            if (!MessageDigest.isEqual(hash, digest(installed))) throw new IOException("Different base APK");
            byte[] buf = new byte[BUFFER];
            try (OutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
                // OGD1 records contain literal bytes followed by an exact range of the installed APK.
                for (int i = 0; i <= 65535; i++) {
                    int literal = in.readInt(), offset = in.readInt(), length = in.readInt();
                    if (literal < 0 || offset < 0 || length < 0 || (long) offset + length > base.length()
                            || (long) literal + length > size) throw new IOException("Invalid patch range");
                    transfer(in, out, buf, literal);
                    size -= literal + length;
                    if (length == 0) {
                        if (size != 0 || offset != 0 || in.read() != -1) throw new IOException("Invalid patch end");
                        return;
                    }
                    base.seek(offset);
                    transfer(base, out, buf, length);
                }
                throw new IOException("Too many patch records");
            }
        } catch (IOException e) {
            target.delete();
            throw e;
        }
    }
}
