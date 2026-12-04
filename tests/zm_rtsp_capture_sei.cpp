/*
 * This file is part of the ZoneMinder Project. See AUTHORS file for Copyright information
 *
 * This program is free software; you can redistribute it and/or modify it
 * under the terms of the GNU General Public License as published by the
 * Free Software Foundation; either version 2 of the License, or (at your
 * option) any later version.
 *
 * This program is distributed in the hope that it will be useful, but WITHOUT
 * ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or
 * FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for
 * more details.
 *
 * You should have received a copy of the GNU General Public License along
 * with this program. If not, see <http://www.gnu.org/licenses/>.
 */

// Ours (AI-LIVE-DETECTION.md, item 18): the SEI zm_rtsp_server puts before each H.264 picture,
// carrying its capture time to the dash's Full resolution pop-out, which reads it back (its
// cameras.html, CAPTURE_SEI). The bytes are the contract between the two.

#include "zm_catch2.h"
#include "zm_rtsp_server_fifo_h264_source.h"

#include <string>
#include <vector>

#if HAVE_RTSP_SERVER
static std::vector<unsigned char> bytes(const std::string &s) {
  return std::vector<unsigned char>(s.begin(), s.end());
}

TEST_CASE("zmCaptureTimeSei", "[rtsp]") {
  SECTION("type 6, user_data_unregistered, our UUID, microseconds big-endian, trailing bits") {
    const std::vector<unsigned char> want = {
      0x06, 0x05, 0x18, 0x55, 0xda, 0x89, 0x05, 0x95, 0x0b, 0x41, 0x82, 0x92, 0xe3, 0x28, 0xeb, 0xd9,
      0x19, 0x19, 0xb0, 0x00, 0x06, 0x28, 0x6b, 0x4d, 0xbd, 0x3e, 0x00, 0x80};
    REQUIRE(bytes(zmCaptureTimeSei(1733291191123456LL)) == want);
  }
  SECTION("two zeros then a byte under 4 get an emulation prevention byte") {
    const std::vector<unsigned char> want = {
      0x06, 0x05, 0x18, 0x55, 0xda, 0x89, 0x05, 0x95, 0x0b, 0x41, 0x82, 0x92, 0xe3, 0x28, 0xeb, 0xd9,
      0x19, 0x19, 0xb0, 0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x00, 0x03, 0x00, 0x02, 0x80};
    REQUIRE(bytes(zmCaptureTimeSei(0x0000000100000002LL)) == want);
  }
}
#endif
