// orbit-helper.rs -- minimal no_std ARMv7 helper, Rust counterpart of
// orbit-helper.c. Kept only as build evidence: it is not packaged and the
// app's backend is the JS Luna service.
//
// Intended build:
//   rustc --target armv7-unknown-linux-gnueabi -O -C panic=abort \
//         -C linker=<clang> orbit-helper.rs
//
// It cannot be built on this host: the installed rustc is the MSVC-only
// 1.98.1 toolchain with just lib/rustlib/x86_64-pc-windows-msvc, so the
// target's `core` crate is missing (no rustup, no rust-src). See
// docs/research/native-service-delivery.md for the exact error.

#![no_std]
#![no_main]

use core::arch::asm;

#[panic_handler]
fn panic(_info: &core::panic::PanicInfo) -> ! {
    loop {}
}

#[no_mangle]
pub extern "C" fn _start() -> ! {
    const MESSAGE: &[u8] = b"orbit-helper-rs: armv7 webos jail probe\n";

    unsafe {
        asm!(
            "svc 0",
            in("r7") 4usize,
            in("r0") 1usize,
            in("r1") MESSAGE.as_ptr(),
            in("r2") MESSAGE.len(),
            lateout("r0") _,
            options(nostack)
        );
        asm!(
            "svc 0",
            in("r7") 1usize,
            in("r0") 0usize,
            options(noreturn)
        );
    }
}
