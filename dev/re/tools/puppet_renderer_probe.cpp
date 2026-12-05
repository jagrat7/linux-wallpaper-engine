#include "WallpaperEngine/Render/Objects/PuppetModel.h"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <iostream>
#include <iterator>
#include <nlohmann/json.hpp>

using WallpaperEngine::Render::Objects::PuppetModel;

int main(int argc, char** argv) {
    if (argc < 2) {
        std::cerr << "Usage: puppet-renderer-probe model.mdl [...]\n";
        return 2;
    }
    nlohmann::json results = nlohmann::json::array();
    for (int index = 1; index < argc; ++index) {
        std::ifstream input(argv[index], std::ios::binary);
        if (!input) return 2;
        const std::vector<char> data{std::istreambuf_iterator<char>(input), {}};
        std::string error;
        const auto model = PuppetModel::parse(data, error);
        nlohmann::json result{{"file", argv[index]}, {"parsed", model.has_value()}, {"error", error}};
        if (model) {
            result["vertices"] = model->positions.size();
            result["bones"] = model->bones.size();
            result["clips"] = model->clips.size();
            result["has_animation"] = model->hasAnimation();
            if (model->hasAnimation()) {
                const auto& clip = model->clips.front();
                std::vector<glm::mat4> skin;
                std::vector<glm::vec3> positions;
                model->evaluateSkinning({{&clip, 1, 1}}, clip.frameCount / static_cast<double>(clip.fps), skin);
                model->skinPositions(skin, positions);
                double maximum = 0;
                for (size_t vertex = 0; vertex < positions.size(); ++vertex) {
                    maximum = std::max(maximum, static_cast<double>(glm::length(positions[vertex] - model->positions[vertex])));
                }
                result["maximum_displacement"] = maximum;
                result["first_clip_id"] = clip.id;
            }
        }
        results.push_back(result);
    }
    std::cout << results.dump(2) << '\n';
}
