#include "WallpaperEngine/Render/Objects/PuppetModel.h"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <iostream>
#include <iterator>
#include <nlohmann/json.hpp>
#include <random>

using WallpaperEngine::Render::Objects::PuppetModel;

int main(int argc, char **argv) {
  if (argc < 2) {
    std::cerr << "Usage: puppet-renderer-probe [--mutate] model.mdl [...]\n";
    return 2;
  }
  nlohmann::json results = nlohmann::json::array();
  const bool mutate = std::string(argv[1]) == "--mutate";
  std::mt19937 random(0x57455055);
  for (int index = mutate ? 2 : 1; index < argc; ++index) {
    std::ifstream input(argv[index], std::ios::binary);
    if (!input)
      return 2;
    const std::vector<char> data{std::istreambuf_iterator<char>(input), {}};
    std::string error;
    if (mutate) {
      for (unsigned iteration = 0; iteration < 1024; ++iteration) {
        auto changed = data;
        if (iteration < 512) {
          changed.resize(data.empty() ? 0 : random() % data.size());
        } else if (!changed.empty()) {
          changed[random() % changed.size()] ^= static_cast<char>(1u << (random() % 8));
        }
        PuppetModel::parse(changed, error);
      }
      results.push_back({{"file", argv[index]}, {"mutations", 1024}});
      continue;
    }
    const auto model = PuppetModel::parse(data, error);
    nlohmann::json result{
        {"file", argv[index]}, {"parsed", model.has_value()}, {"error", error}};
    if (model) {
      result["vertices"] = model->positions.size();
      result["bones"] = model->bones.size();
      result["clips"] = model->clips.size();
      result["has_animation"] = model->hasAnimation();
      result["animation_clips"] = nlohmann::json::array();
      bool finite = true;
      for (const auto &clip : model->clips) {
        std::vector<glm::mat4> skin;
        std::vector<glm::vec3> positions;
        double maximum = 0;
        for (const double fraction : {0.0, 0.5, 1.0}) {
          model->evaluateSkinning(
              {{&clip, 1, 1}},
              fraction * clip.frameCount / static_cast<double>(clip.fps), skin);
          model->skinPositions(skin, positions);
          for (size_t vertex = 0; vertex < positions.size(); ++vertex) {
            for (unsigned component = 0; component < 3; ++component)
              finite &= std::isfinite(positions[vertex][component]);
            maximum = std::max(
                maximum, static_cast<double>(glm::length(
                             positions[vertex] - model->positions[vertex])));
          }
        }
        result["animation_clips"].push_back(
            {{"id", clip.id},
             {"name", clip.name},
             {"channels", clip.channels.size()},
             {"flags", clip.channelFlags},
             {"maximum_displacement", maximum}});
        if (!result.contains("first_clip_id")) {
          result["maximum_displacement"] = maximum;
          result["first_clip_id"] = clip.id;
        }
      }
      result["finite"] = finite;
    }
    results.push_back(result);
  }
  std::cout << results.dump(2) << '\n';
}
