/*
 * orbit-helper.c -- minimal freestanding ARMv7 helper for webOS TV 3.0.
 *
 * Purpose: prove, from this Windows host, that clang can emit a static
 * ARM EABI executable that would run inside a webOS 3.x app jail. It does
 * not touch the network or the Luna bus; it writes one line to stdout and
 * exits. Nothing in the app ships it: the app's backend is the JS Luna
 * service in services/com.orbit.iptv.relay.
 *
 * Built with:
 *   clang --target=armv7-unknown-linux-gnueabi -nostdlib -static
 *         -ffreestanding -fno-builtin -march=armv7-a -mfloat-abi=softfp
 *         -mfpu=vfpv3-d16 -marm -Os -Wl,-e,_start
 *         -o orbit-helper orbit-helper.c
 *
 * No libc: Linux ARM EABI syscalls use r7 for the number and r0-r6 for
 * the arguments, trapped with `svc 0`.
 */

typedef unsigned int u32;

#define SYS_EXIT 1
#define SYS_WRITE 4

static int sys_write(int fd, const void *buf, u32 len)
{
    register int r0 __asm__("r0") = fd;
    register const void *r1 __asm__("r1") = buf;
    register u32 r2 __asm__("r2") = len;
    register int r7 __asm__("r7") = SYS_WRITE;

    __asm__ volatile("svc 0" : "+r"(r0) : "r"(r1), "r"(r2), "r"(r7) : "memory");
    return r0;
}

static void sys_exit(int status)
{
    register int r0 __asm__("r0") = status;
    register int r7 __asm__("r7") = SYS_EXIT;

    for (;;) {
        __asm__ volatile("svc 0" : : "r"(r0), "r"(r7) : "memory");
    }
}

void _start(void)
{
    static const char message[] = "orbit-helper: armv7 webos jail probe\n";

    sys_write(1, message, sizeof(message) - 1);
    sys_exit(0);
}
