import java.net.StandardProtocolFamily;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

public final class Attach {

	public static void main(String[] args) throws Exception {
		Path tmp = Path.of("/proc/1/root/tmp");
		Path socket = tmp.resolve(".java_pid1");
		if (!Files.exists(socket)) {
			Path trigger = tmp.resolve(".attach_pid1");
			if (!Files.exists(trigger)) {
				Files.createFile(trigger);
			}
			ProcessHandle.of(1).orElseThrow();
			System.out.println("TRIGGERED");
			for (int i = 0; i < 100 && !Files.exists(socket); i++) {
				Thread.sleep(100);
			}
		}
		for (String command : args) {
			try (SocketChannel channel = SocketChannel.open(StandardProtocolFamily.UNIX)) {
				channel.connect(UnixDomainSocketAddress.of(socket));
				channel.write(ByteBuffer.wrap(("1\0jcmd\0" + command + "\0\0\0").getBytes(StandardCharsets.UTF_8)));
				ByteBuffer buffer = ByteBuffer.allocate(1 << 16);
				System.out.println("== " + command);
				while (channel.read(buffer) >= 0) {
					System.out.print(new String(buffer.array(), 0, buffer.position(), StandardCharsets.UTF_8));
					buffer.clear();
				}
			}
		}
	}
}
